import './styles.css';
import { EventBus } from './EventBus.js';
import { Settings } from './Settings.js';
import { MediaDB } from './MediaDB.js';
import { AudioEngine } from './AudioEngine.js';
import { SceneManager } from './Scene.js';
import { CameraRig } from './CameraRig.js';
import { Lighting } from './Lighting.js';
import { Interaction } from './Interaction.js';
import { MediaManager } from './MediaManager.js';
import { Props } from './Props.js';
import { VRMode } from './VRMode.js';
import { UI } from './UI.js';
import { clamp } from './utils/math.js';

function showFatal(message) {
  const el = document.getElementById('fatal');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

function registerServiceWorker() {
  if (!import.meta.env.PROD) return;
  if (!/^https?:$/.test(window.location.protocol)) return;
  if (window.Capacitor?.isNativePlatform?.()) return;
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    const swUrl = new URL('sw.js', document.baseURI).href;
    navigator.serviceWorker.register(swUrl).catch((error) => {
      console.warn('[main] service worker registration failed', error);
    });
  });
}

function boot() {
  const canvas = document.getElementById('scene');
  if (!canvas) throw new Error('The scene canvas is missing.');

  const isAppleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const bus = new EventBus();
  const settings = new Settings(bus);
  const db = new MediaDB();
  const audio = new AudioEngine();

  const sceneManager = new SceneManager({ canvas, bus, settings, isAppleMobile });
  const cameraRig = new CameraRig({ camera: sceneManager.camera, domElement: canvas, bus, settings });
  sceneManager.cameraRig = cameraRig;

  const media = new MediaManager({
    scene: sceneManager.scene,
    bus,
    settings,
    db,
    renderer: sceneManager.renderer,
    domElement: canvas,
  });
  const props = new Props({ scene: sceneManager.scene, bus, settings, audio, cameraRig });
  const lighting = new Lighting({ scene: sceneManager.scene, bus, settings, renderer: sceneManager.renderer });
  const vrMode = new VRMode({
    scene: sceneManager.scene,
    renderer: sceneManager.renderer,
    camera: sceneManager.camera,
    cameraRig,
    bus,
    settings,
    media,
    audio,
    isAppleMobile,
  });
  const interaction = new Interaction({ vrMode, bus });
  const ui = new UI({ bus, settings, vrMode, media, cameraRig });

  vrMode.init();
  ui.init();
  media.init();
  props.init();

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    bus.emit('ui:toast', {
      message: 'Graphics context was lost. Reload the page to restore the room.',
      type: 'error',
      duration: 6000,
    });
  });

  // Audio contexts and video playback may only start after a user gesture.
  const unlock = () => {
    audio.unlock();
    media.unlockPlayback();
  };
  window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
  window.addEventListener('touchend', unlock, { passive: true, capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') media.unlockPlayback();
  });

  let resetting = false;
  bus.on('app:resetEverything', async () => {
    if (resetting) return;
    resetting = true;
    try {
      if (vrMode.usingXR) {
        try {
          await vrMode.xr.session?.end();
        } catch {
          /* session may already be ending */
        }
      } else if (vrMode.active) {
        vrMode.exitSBS();
      }
      audio.unlock();
      await media.destroyAll();
      await audio.dispose?.();
      settings.resetAll();
    } catch (error) {
      console.warn('[main] reset failed', error);
    }
    window.location.reload();
  });

  registerServiceWorker();

  let last = performance.now();
  sceneManager.renderer.setAnimationLoop((time) => {
    const now = typeof time === 'number' ? time : performance.now();
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    const elapsed = now / 1000;

    try {
      cameraRig.update(dt, elapsed);
      vrMode.update(dt, elapsed);
      props.update(dt, elapsed);
      lighting.update(dt, elapsed);
      interaction.update(dt);
      media.update(dt);
      if (!vrMode.render(dt)) sceneManager.renderNormal(dt, elapsed);
    } catch (error) {
      console.error('[main] frame failed', error);
    }
  });
}

try {
  boot();
} catch (error) {
  console.error('[main] failed to start', error);
  showFatal(
    'Room Simulator could not start. It needs a browser with WebGL enabled — please try a recent version of Chrome, Edge, Firefox or Safari. ' +
      (error?.message ? `(${error.message})` : ''),
  );
}
