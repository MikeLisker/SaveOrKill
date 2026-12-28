/**
 * Analizador de audio compartido para el fondo animado.
 *
 * IMPORTANTE: nunca tocamos la reproducción real. La primera versión usaba
 * `createMediaElementSource(el)`, que REDIRIGE PERMANENTEMENTE la salida del
 * <audio> a través del grafo de Web Audio — si el AudioContext se queda
 * suspendido (política de autoplay, típico en el primer gesto del usuario),
 * el audio se queda mudo aunque el elemento siga "reproduciendo". Eso rompió
 * las previews.
 *
 * Ahora usamos `captureStream()`, que da una COPIA en paralelo de lo que
 * suena sin desviar el camino original: el <audio> sigue sonando exactamente
 * igual que antes, se conecte o no el analizador. Si el navegador no soporta
 * `captureStream` (Safari antiguo) o el origen queda "contaminado" por CORS,
 * el analizador simplemente no recibe datos reales y usamos un envolvente
 * simulado — el fondo se sigue viendo "vivo", pero el audio nunca depende de
 * que esto funcione.
 */

import { getSongVariation } from './visualState';

export interface Bands {
  bass: number;
  mid: number;
  treble: number;
  overall: number;
  /** Pulso 0-1: sube de golpe en un "golpe" de graves y decae — para
   *  animar EN el ritmo en vez de seguir el volumen general sin más. */
  beat: number;
}

const FFT_SIZE = 256;
const SILENCE_FRAMES_THRESHOLD = 30;

let audioContext: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let freqData: Uint8Array<ArrayBuffer> | null = null;
let connectedElement: HTMLAudioElement | null = null;
let silentFrameCount = 0;

const sourceNodes = new WeakMap<HTMLAudioElement, MediaStreamAudioSourceNode>();

interface CaptureCapableElement extends HTMLAudioElement {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
}

function ensureContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;

  audioContext = new Ctor();
  analyser = audioContext.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  // Menos suavizado que el valor por defecto (0.8): así los golpes de graves
  // se notan como golpes, no como una ola continua que nunca marca el ritmo.
  analyser.smoothingTimeConstant = 0.55;
  freqData = new Uint8Array(analyser.frequencyBinCount);

  // El analizador solo se procesa si llega (directa o indirectamente) al
  // destino, pero no queremos OÍR esta copia (el <audio> original ya suena
  // por su cuenta) — la pasamos por una ganancia a 0.
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;
  analyser.connect(silentGain);
  silentGain.connect(audioContext.destination);

  return audioContext;
}

/** Reanuda el AudioContext si el navegador lo suspendió (política de autoplay). */
let resuming = false;
export function resumeAudioContext(): void {
  if (!resuming && audioContext?.state === 'suspended') {
    resuming = true;
    audioContext.resume().catch(() => {}).finally(() => { resuming = false; });
  }
}

/**
 * Registra el <audio> de las previews. Pasa `null` cuando ya no hay
 * elemento activo (p.ej. al salir de la pantalla de juego).
 *
 * Nunca lanza ni bloquea la reproducción: cualquier fallo aquí deja el
 * fondo en modo simulado, sin tocar el <audio>.
 */
export function registerAudioElement(el: HTMLAudioElement | null): void {
  if (connectedElement && connectedElement !== el) {
    sourceNodes.get(connectedElement)?.disconnect();
    sourceNodes.delete(connectedElement);
    connectedElement.removeEventListener('pause', pauseShadow);
  }
  connectedElement = el;
  el?.addEventListener('pause', pauseShadow);
  silentFrameCount = 0;
  bassHistory = [];
  beatEnergy = 0;
  if (!el) {
    shadowAudio?.pause();
    return;
  }

  const ctx = ensureContext();
  if (!ctx || !analyser || sourceNodes.has(el)) {
    resumeAudioContext();
    return;
  }

  try {
    const target = el as CaptureCapableElement;
    const capture = target.captureStream?.bind(target) ?? target.mozCaptureStream?.bind(target);
    const stream = capture?.();
    if (stream && stream.getAudioTracks().length > 0) {
      const node = ctx.createMediaStreamSource(stream);
      node.connect(analyser);
      sourceNodes.set(el, node);
    }
  } catch {
    // Sin soporte o stream sin pista de audio todavía: nos quedamos en modo simulado.
  }
  resumeAudioContext();
}

/**
 * Elemento de audio "sombra": copia muda del preview, en paralelo, con
 * `crossOrigin = 'anonymous'`.
 *
 * Por qué existe: `captureStream()` sobre el <audio> PRINCIPAL (arriba)
 * suele dar datos "contaminados" (todo ceros) cuando el preview viene de
 * un CDN de terceros (Deezer/Apple/Spotify) sin cabeceras CORS abiertas,
 * porque ese elemento nunca se marcó `crossOrigin` — a propósito, para no
 * arriesgar que la reproducción real falle si el CDN no responde con CORS
 * (ver audioSource.ts arriba). Como consecuencia, el fondo terminaba
 * SIEMPRE en el envolvente simulado, nunca con el ritmo real de la canción.
 *
 * Esta copia sombra intenta lo contrario: pide el mismo audio con CORS. Si
 * el CDN lo permite, el analizador recibe datos reales y las ondas laten
 * con el ritmo de verdad. Si no lo permite, esta copia simplemente falla
 * en silencio (nunca se oye, nunca se muestra) y todo sigue exactamente
 * como antes — cero riesgo para la reproducción real.
 */
let shadowAudio: HTMLAudioElement | null = null;
function pauseShadow() {
  if (connectedElement?.paused) shadowAudio?.pause();
}
let shadowConnected = false;

function ensureShadowAudio(ctx: AudioContext): HTMLAudioElement | null {
  if (shadowAudio) return shadowAudio;
  try {
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.muted = true;
    el.volume = 0;
    el.preload = 'auto';
    shadowAudio = el;
  } catch {
    return null;
  }

  try {
    if (!analyser) return shadowAudio;
    const node = ctx.createMediaElementSource(shadowAudio);
    node.connect(analyser);
    shadowConnected = true;
  } catch {
    // No se pudo enganchar al grafo de Web Audio: seguimos sin datos reales.
  }
  return shadowAudio;
}

/**
 * Sincroniza la copia sombra con la canción que acaba de empezar a sonar
 * en el elemento principal. No necesita estar perfectamente alineada al
 * frame: solo alimenta el analizador para el efecto visual, no se oye.
 */
export function syncShadowAnalysis(url: string): void {
  const ctx = ensureContext();
  if (!ctx || !analyser) return;
  const el = ensureShadowAudio(ctx);
  if (!el || !shadowConnected) return;

  try {
    el.src = url;
    el.currentTime = 0;
    el.play().catch(() => {
      // CORS no permitido por el CDN, o el navegador la bloqueó: nos
      // quedamos con lo que ya venga de captureStream (o el modo simulado).
    });
  } catch {
    // Cambiar de src puede lanzar en navegadores raros; lo ignoramos.
  }
}

export function isAudioPlaying(): boolean {
  return !!connectedElement && !connectedElement.paused && !connectedElement.ended;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/*
 * Detección de golpes MUY simple (energía de graves por encima de la media
 * reciente): es la técnica clásica de "onset detection" de toda la vida,
 * nada de FFT avanzado. Sube de golpe cuando hay un pico y decae rápido,
 * así el fondo "marca" los golpes en vez de solo seguir el volumen medio.
 */
const BASS_HISTORY_SIZE = 30; // ~0.5s a 60fps
let bassHistory: number[] = [];
let beatEnergy = 0;

function detectBeat(bass: number): number {
  bassHistory.push(bass);
  if (bassHistory.length > BASS_HISTORY_SIZE) bassHistory.shift();

  const avg = bassHistory.reduce((sum, v) => sum + v, 0) / bassHistory.length;
  const variance = bassHistory.reduce((sum, v) => sum + (v - avg) * (v - avg), 0) / bassHistory.length;
  const threshold = avg * 1.35 + variance * 1.5;

  if (bass > threshold && bass > 0.12) {
    beatEnergy = 1;
  } else {
    beatEnergy *= 0.82;
  }
  return clamp01(beatEnergy);
}

/** Envolvente procedural: se usa cuando no hay datos reales de FFT pero algo debería sonar. */
function simulateBands(nowMs: number): Bands {
  // Velocidad por canción (ver ./visualState): sin datos reales, al menos
  // que el pulso "sienta" distinto de una canción a otra.
  const { speed } = getSongVariation();
  const t = (nowMs / 1000) * speed;

  // Pulso tipo bombo: ataque instantáneo + caída exponencial, ~2 golpes/seg
  // a velocidad base — se nota como ritmo, no como una ola suave.
  const cyclePos = (t * 2.0) % 1.0;
  const beat = Math.exp(-cyclePos * 6.0);

  const bass = clamp01(0.3 + beat * 0.55);
  const mid = clamp01(0.28 + Math.sin(t * 2.1 + 1) * 0.12 + beat * 0.15);
  const treble = clamp01(0.22 + Math.sin(t * 3.3 + 2) * 0.12);
  return { bass, mid, treble, overall: (bass + mid + treble) / 3, beat: clamp01(beat) };
}

const IDLE_BANDS: Bands = { bass: 0, mid: 0, treble: 0, overall: 0, beat: 0 };

/**
 * Devuelve el estado espectral actual. `nowMs` debe venir del mismo reloj
 * que usa el bucle de render (p.ej. el timestamp de requestAnimationFrame).
 */
export function getBands(nowMs: number): Bands {
  const playing = isAudioPlaying();

  if (analyser && freqData && connectedElement) {
    analyser.getByteFrequencyData(freqData);
    const len = freqData.length;
    const bassEnd = Math.max(1, Math.floor(len * 0.15));
    const midEnd = Math.max(bassEnd + 1, Math.floor(len * 0.5));

    let bassSum = 0, midSum = 0, trebleSum = 0;
    for (let i = 0; i < bassEnd; i++) bassSum += freqData[i];
    for (let i = bassEnd; i < midEnd; i++) midSum += freqData[i];
    for (let i = midEnd; i < len; i++) trebleSum += freqData[i];

    const bass = bassSum / bassEnd / 255;
    const mid = midSum / (midEnd - bassEnd) / 255;
    const treble = trebleSum / (len - midEnd) / 255;
    const overall = (bass + mid + treble) / 3;

    silentFrameCount = overall < 0.015 ? silentFrameCount + 1 : 0;

    if (silentFrameCount < SILENCE_FRAMES_THRESHOLD) {
      return { bass, mid, treble, overall, beat: detectBeat(bass) };
    }
  }

  return playing ? simulateBands(nowMs) : IDLE_BANDS;
}
