import { ensureContext, resumeAudioContext } from './background/audioSource';

export const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

type Output = { player: HTMLAudioElement; gain: GainNode };
const outputs = new WeakMap<HTMLAudioElement, Output>();
let level = 1;

// Safari puede ignorar HTMLMediaElement.volume. El control solo cambia
// la ganancia, sin pausar, buscar otra posición ni reiniciar el clip.
export function setPreviewVolume(native: HTMLAudioElement, value: number) {
  level = Math.min(1, Math.max(0, value));
  const output = outputs.get(native);
  if (output) {
    const { gain } = output;
    gain.gain.setTargetAtTime(level, gain.context.currentTime, 0.004);
    resumeAudioContext();
  }
  // Salida nativa de escritorio, Android y recursos sin permiso CORS.
  native.defaultMuted = level === 0;
  native.muted = level === 0;
  try { native.volume = level; } catch { /* Solo volumen físico. */ }
}

// Un único reproductor conectado por sesión. El original queda disponible
// para URLs que el navegador no autorice a procesar con Web Audio.
export function iosOutput(native: HTMLAudioElement) {
  if (!isIOS()) return;
  let output = outputs.get(native);
  if (!output) {
    try {
      const ctx = ensureContext();
      if (!ctx) return;
      const player = new Audio();
      player.crossOrigin = 'anonymous';
      const gain = ctx.createGain();
      gain.gain.value = level;
      ctx.createMediaElementSource(player).connect(gain);
      gain.connect(ctx.destination);
      output = { player, gain };
      outputs.set(native, output);
    } catch { return; }
  }
  resumeAudioContext();
  return output;
}
