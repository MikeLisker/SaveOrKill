import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import gsap from 'gsap';
import { getBands, isAudioPlaying, resumeAudioContext } from './audioSource';
import { getVisualMode, getSongVariation, type VisualGameMode } from './visualState';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Simplex noise 2D — Ashima Arts / Ian McEwan (dominio público, uso estándar en shaders WebGL).
const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uBeat;
  uniform float uReactive;
  uniform float uModeSave;
  uniform float uModeEliminate;
  uniform float uSpeed;
  uniform float uSeed;
  uniform vec2 uResolution;

  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439,
             -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
          + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  void main() {
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;

    // uSpeed y uSeed vienen del id de la canción (ver ./visualState): sin
    // BPM real disponible, cada canción recibe un ritmo y un desplazamiento
    // de patrón propios para no repetir siempre el mismo pulso.
    float t = uTime * 0.13 * uSpeed;
    vec2 seedOffset = vec2(uSeed * 41.0, uSeed * 17.0);

    // uBeat es un PULSO (golpe + caída), no el volumen continuo. Antes casi
    // todo el movimiento dependía de él, así que entre golpes el fondo se
    // quedaba casi quieto (t avanzaba muy despacio) y en el golpe daba un
    // salto brusco de brillo — se veía como un parpadeo, no como algo vivo.
    // Ahora hay flujo de base SIEMPRE presente (t más rápido + dos capas de
    // ruido a distinta velocidad/escala) y el golpe solo lo acentúa un poco.
    float kick = uBeat * mix(0.12, 0.55, uReactive);

    float warp = snoise(uv * 1.0 + t + seedOffset) * (0.65 + kick * 0.5);
    vec2 p = uv + warp * 0.22;

    float n1 = snoise(p * 1.3 - t * 1.15 + seedOffset);
    float n2 = snoise(p * 0.55 + t * 0.6 - seedOffset * 0.7);
    float glow = smoothstep(-0.15, 0.8, mix(n1, n2, 0.45) + kick * 0.18);

    vec3 dark = vec3(0.118, 0.098, 0.129);
    vec3 purple = vec3(0.502, 0.086, 0.780);
    vec3 pink = vec3(0.961, 0.259, 0.796);

    // SALVAR = colores vivos (verde brillante); ELIMINAR = rojizos. Fuera de
    // partida se queda en el morado/rosa neutro de siempre.
    vec3 saveColor = vec3(0.58, 1.0, 0.42);
    vec3 saveColorBright = vec3(0.78, 1.0, 0.6);
    vec3 killColor = vec3(0.98, 0.34, 0.29);
    vec3 killColorDeep = vec3(0.5, 0.05, 0.07);

    vec3 accentA = mix(purple, saveColor, uModeSave);
    accentA = mix(accentA, killColorDeep, uModeEliminate);
    vec3 accentB = mix(pink, saveColorBright, uModeSave);
    accentB = mix(accentB, killColor, uModeEliminate);

    vec3 color = mix(dark, accentA, glow * 0.4);
    color = mix(color, accentB, pow(glow, 2.2) * 0.3);
    color += kick * 0.02 * accentB; // acento muy sutil en el golpe, ya no domina el efecto

    float dist = length(uv);
    float vignette = smoothstep(1.35, 0.15, dist);
    color *= mix(0.55, 1.0, vignette);

    gl_FragColor = vec4(color, 1.0);
  }
`;

/**
 * Fondo animado de pantalla completa, montado una única vez en la raíz de
 * la app. En reposo respira con un movimiento suave; en cuanto suena una
 * preview en GamePlay se vuelve reactivo al audio (ver ./audioSource).
 *
 * Si WebGL no está disponible, el canvas queda transparente y se ve el
 * degradado estático de App.css que sigue puesto en el body como respaldo.
 */
export default function AudioReactiveBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
    } catch {
      return; // Sin WebGL: dejamos el degradado CSS de respaldo visible.
    }


    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    camera.position.z = 1;

    const uniforms = {
      uTime: { value: 0 },
      uBeat: { value: 0 },
      uReactive: { value: 0 },
      uModeSave: { value: 0 },
      uModeEliminate: { value: 0 },
      uSpeed: { value: 1 },
      uSeed: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
    };

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    scene.add(mesh);

    // El tamaño CSS y la interfaz se mantienen a resolución nativa.
    const frameMs = 1000 / 30;
    let nextFrame = 0;
    let quality = 1;
    let sampleStart = 0;
    let frames = 0;
    let stableWindows = 0;
    function resetSample() {
      frames = 0;
      sampleStart = 0;
      stableWindows = 0;
    }
    function sizeBuffer() {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const mobile = window.matchMedia('(pointer: coarse)').matches || Math.min(w, h) < 600;
      const budget = mobile ? 640_000 : 2_073_600;
      const scale = quality * Math.min(window.devicePixelRatio || 1,
        mobile || reducedMotion ? 1 : 1.75, Math.sqrt(budget / (w * h)));
      const width = Math.max(1, Math.round(w * scale));
      const height = Math.max(1, Math.round(h * scale));
      if (canvas!.width !== width || canvas!.height !== height) {
        renderer.setSize(width, height, false);
      }
      uniforms.uResolution.value.set(w, h);
    }
    const resize = () => {
      resetSample();
      sizeBuffer();
      if (reducedMotion) renderer.render(scene, camera);
    };
    sizeBuffer();
    window.addEventListener('resize', resize);

    const reactiveState = { value: 0 };
    let wasPlaying = false;
    let rafId = 0;

    // SALVAR/ELIMINAR tiñen el fondo (ver ./visualState); se difuminan con
    // gsap para no dar un salto brusco al cambiar de modo.
    const modeState = { save: 0, eliminate: 0 };
    let lastMode: VisualGameMode | null = null;

    // Velocidad y patrón por canción: sin BPM real, se suavizan con un lerp
    // por frame para que el cambio de una canción a otra no sea un salto.
    const variationState = { speed: 1, seed: 0 };

    const start = () => {
      if (rafId || document.hidden) return;
      nextFrame = 0;
      resetSample();
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!reducedMotion) {
        start();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    function tick(nowMs: number) {
      // Acumular el intervalo evita redondear a 20 fps en pantallas de 60 Hz.
      if (nowMs + 0.5 < nextFrame) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (!nextFrame || nowMs - nextFrame >= frameMs) nextFrame = nowMs;
      nextFrame += frameMs;

      // Reducir solo la resolución si se pierden cuadros de forma sostenida.
      if (!sampleStart) sampleStart = nowMs;
      else frames++;
      const elapsed = nowMs - sampleStart;
      if (elapsed >= 2000) {
        const fps = frames * 1000 / elapsed;
        const previous = quality;
        stableWindows = fps >= 29 ? stableWindows + 1 : 0;
        if (fps < 27) quality = Math.max(0.55, quality - 0.15);
        else if (stableWindows >= 5) quality = Math.min(1, quality + 0.15);
        if (quality !== previous) {
          sizeBuffer();
          stableWindows = 0;
        }
        sampleStart = nowMs;
        frames = 0;
      }
      const playing = isAudioPlaying();
      if (playing) resumeAudioContext();

      const playingNow = playing;
      if (playingNow !== wasPlaying) {
        wasPlaying = playingNow;
        gsap.to(reactiveState, {
          value: playingNow ? 1 : 0,
          duration: playingNow ? 0.6 : 1.4,
          ease: playingNow ? 'power2.out' : 'power2.inOut',
          overwrite: true,
        });
      }

      const mode = getVisualMode();
      if (mode !== lastMode) {
        lastMode = mode;
        gsap.to(modeState, {
          save: mode === 'save' ? 1 : 0,
          eliminate: mode === 'eliminate' ? 1 : 0,
          duration: 1.1,
          ease: 'power2.inOut',
          overwrite: true,
        });
      }

      const variation = getSongVariation();
      const easing = playing ? 1 - 0.99 ** 2 : 0.01;
      variationState.speed += (variation.speed - variationState.speed) * easing;
      variationState.seed += (variation.seed - variationState.seed) * easing;

      const bands = getBands(nowMs);
      uniforms.uTime.value = nowMs / 1000;
      uniforms.uBeat.value = bands.beat;
      uniforms.uReactive.value = reactiveState.value;
      uniforms.uModeSave.value = modeState.save;
      uniforms.uModeEliminate.value = modeState.eliminate;
      uniforms.uSpeed.value = variationState.speed;
      uniforms.uSeed.value = variationState.seed;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    }

    if (reducedMotion) {
      renderer.render(scene, camera); // un solo cuadro estático, sin animación ni RAF
    } else {
      start();
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      gsap.killTweensOf(reactiveState);
      gsap.killTweensOf(modeState);
      mesh.geometry.dispose();
      material.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 'var(--z-background)',
        pointerEvents: 'none',
        display: 'block',
        // Bien desenfocado: queda como un resplandor de fondo, no como
        // formas nítidas que compitan por la atención con el juego.
        filter: 'blur(clamp(28px, 5vw, 64px))',
        transform: 'scale(1.1)', // tapa el borde transparente que deja el blur
      }}
    />
  );
}
