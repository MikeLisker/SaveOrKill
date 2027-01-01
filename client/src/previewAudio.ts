import { isIOS, iosOutput } from './previewVolume';
import { registerAudioElement, resumeAudioContext, syncShadowAnalysis } from './background/audioSource';
import { setCurrentSong } from './background/visualState';
import type { Song } from './types';

export const CLIP_MS = 10000;
export type Playback = 'loading' | 'playing' | 'blocked' | 'failed';

// 80 ms de silencio PCM local. Reutilizamos el mismo elemento durante toda la
// sesión y lo activamos directamente al pulsar Continuar, antes de la red.
let silence: string | undefined;
export function primeAudio(audio: HTMLAudioElement | null) {
  if (!audio) return;
  resumeAudioContext();
  if (!silence) {
    const bytes = new Uint8Array(44 + 640);
    const view = new DataView(bytes.buffer);
    const label = (offset:number, text:string) => bytes.set(new TextEncoder().encode(text), offset);
    label(0,'RIFF'); label(8,'WAVEfmt '); label(36,'data');
    for (const [i,n] of [[4,676],[16,16],[24,8000],[28,8000],[40,640]]) view.setUint32(i,n,true);
    for (const [i,n] of [[20,1],[22,1],[32,1],[34,8]]) view.setUint16(i,n,true);
    bytes.fill(128,44);
    silence = URL.createObjectURL(new Blob([bytes], {type:'audio/wav'}));
  }
  const output = iosOutput(audio);
  if (output) {
    output.player.src = silence;
    output.player.play().catch(() => {});
  }
  audio.src = silence;
  audio.play().catch(() => { /* Se ofrecerá el botón de activación si hace falta. */ });
}

export function playClip(native: HTMLAudioElement, song: Song, offset: number,
  status: (state: Playback) => void, ended?: () => void) {
  const output = iosOutput(native);
  let player = output?.gain.context.state === 'running' ? output.player : native;
  let stop: (() => void) | undefined;
  let started = false;
  const start = () => {
    if (isIOS()) {
      window.dispatchEvent(new CustomEvent('preview-native-volume', { detail: player === native }));
      if (output) registerAudioElement(player);
    }
    stop = playMedia(player, song, offset, value => {
      if (value === 'playing') started = true;
      if (!started && player !== native && (value === 'failed' || value === 'blocked')) {
        // El origen puede impedir Web Audio. Reintentar la misma canción.
        queueMicrotask(() => {
          if (!stop || started || player === native) return;
          stop();
          player = native;
          start();
        });
      } else status(value);
    }, ended);
  };
  start();
  return Object.assign(() => {
    stop?.();
    stop = undefined;
    if (isIOS()) window.dispatchEvent(new CustomEvent('preview-native-volume', { detail: false }));
  }, {
    elapsed: () => started ? Math.max(offset, player.currentTime * 1000) : offset,
    paused: () => player.paused,
  });
}

function playMedia(audio: HTMLAudioElement, song: Song, offset: number,
  status: (state:Playback) => void, ended?: () => void) {
  let disposed = false;
  let retry: number | undefined;
  let watchdog: number | undefined;
  let playing = false;
  const url = song.previewUrl;

  const onPlaying = () => {
    if (disposed || !url) return;
    playing = true;
    window.clearTimeout(watchdog);
    status('playing');
    setCurrentSong(song.id);
    // Evita abrir una segunda pista simultánea en dispositivos táctiles.
    if (!navigator.maxTouchPoints) syncShadowAnalysis(url);
  };
  const onPause = () => {
    if (!disposed && playing && audio.paused && !audio.ended) {
      playing = false;
      status('blocked');
    }
  };
  const onEnd = () => { if (!disposed && audio.ended) ended ? ended() : status('failed'); };
  const onError = () => { if (!disposed) status('failed'); };
  const attempt = (again: boolean) => {
    if (!url || disposed) return;
    const fail = (err: unknown) => {
      if (disposed) return;
      if ((err as Error)?.name === 'NotAllowedError') {
        window.clearTimeout(watchdog);
        status('blocked');
      } else if (!again) {
        retry = window.setTimeout(() => attempt(true), 300);
      } else onError();
    };
    try {
      resumeAudioContext();
      audio.src = url;
      audio.load();
      audio.muted = audio.defaultMuted;
      const position = offset;
      if (position > 150) audio.currentTime = position / 1000;
      audio.play()?.catch(fail);
    } catch (error) { fail(error); }
  };
  audio.addEventListener('playing', onPlaying);
  audio.addEventListener('pause', onPause);
  audio.addEventListener('ended', onEnd);
  audio.addEventListener('error', onError);
  status('loading');
  watchdog = window.setTimeout(() => { if (!disposed && !playing) status('failed'); }, 3500);
  if (url) attempt(false);
  else onError();
  return () => {
    disposed = true;
    window.clearTimeout(retry);
    window.clearTimeout(watchdog);
    audio.removeEventListener('playing', onPlaying);
    audio.removeEventListener('pause', onPause);
    audio.removeEventListener('ended', onEnd);
    audio.removeEventListener('error', onError);
    audio.pause();
  };
}

// El invitado conserva su propia cola. Solo cuenta el tiempo recorrido por
// el reproductor, nunca los segundos que el teléfono estuvo suspendido.
export function playSequence(
  audio: HTMLAudioElement,
  songs: Song[],
  voteDeadline: () => number | null,
  notify: (index: number, state: Playback, remainingMs: number) => void,
  resumeAt?: {index:number;position:number},
) {
  // En escritorio una pestaña oculta sigue reproduciendo. iPadOS puede identificarse como Mac.
  const mobile = isIOS() || /Android|Mobile/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse) and (hover: none)').matches);
  const suspended = () => mobile && document.hidden;
  let index = resumeAt?.index ?? 0;
  let position = resumeAt?.position ?? 0;
  let state: Playback = 'loading';
  let disposed = false;
  let cancel: ReturnType<typeof playClip> | undefined;
  let limit = CLIP_MS;
  let lastProgress = 0;
  let failures = 0;
  let failedAt = 0;
  let active = false;
  const report = () => notify(index, state, Math.max(0, limit - position));
  const pause = () => {
    if (active && state === 'playing') position = Math.max(position, cancel?.elapsed() ?? position);
    active = false;
    cancel?.();
    cancel = undefined;
  };
  const next = (): void => {
    if (disposed || index >= songs.length) return;
    pause();
    index++;
    position = 0;
    limit = CLIP_MS;
    failures = 0;
    state = 'loading';
    report();
    start();
  };
  const start = (): void => {
    if (disposed || suspended() || index >= songs.length) return;
    pause();
    if (position >= limit) return next();
    active = true;
    lastProgress = Date.now();
    state = 'loading';
    cancel = playClip(audio, songs[index], position, value => {
      if (!active || disposed) return;
      if (value === 'failed' && state !== 'failed') failedAt = Date.now();
      if (value === 'playing') lastProgress = Date.now();
      state = value;
      report();
    }, next);
  };
  const tick = () => {
    if (disposed || !active || suspended()) return;
    const now = Date.now();
    if (state === 'blocked') return;
    if (state === 'failed') {
      // Una URL definitivamente rota no debe dejar a toda la sala atrapada.
      if (failures === 0 && now - failedAt > 650) { failures++; start(); }
      else if (failures && now - failedAt > 4000) next();
      return;
    }
    if (now - lastProgress > 4500) {
      state = 'failed';
      failedAt = now;
      report();
      return;
    }
    if (state !== 'playing') return;
    const current = cancel?.elapsed() ?? position;
    if (current > position) {
      lastProgress = now;
      position = current;
    }
    // Si VOTAR ya está abierto, repartir el tiempo entre los fragmentos
    // pendientes y reservar cuatro segundos para que el invitado elija.
    const deadline = voteDeadline();
    if (deadline !== null) {
      const left = songs.length - index;
      const budget = deadline - now - 4000;
      const share = (budget + position) / left;
      limit = Math.min(limit, Math.max(1000, share));
    }
    if (position >= limit) next();
    else report();
  };
  const onVisibility = () => {
    if (suspended()) pause();
    else if (document.hidden) return;
    else if (!active || cancel?.paused() || state === 'blocked') start();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', onVisibility);
  window.addEventListener('focus', onVisibility);
  if (!mobile) audio.addEventListener('timeupdate', tick);
  const timer = window.setInterval(tick, 100);
  start();
  return {
    resume: start,
    dispose() {
      disposed = true;
      pause();
      window.clearInterval(timer);
      audio.removeEventListener('timeupdate', tick);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', onVisibility);
      window.removeEventListener('focus', onVisibility);
    }
  };
}

