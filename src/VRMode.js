import * as THREE from 'three';
import { CAMERA_BASE } from './constants.js';
import { clamp, degToRad, lerp } from './utils/math.js';

const EYE_FOV = 72;
const RING_RADIUS = 22;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const ZEE = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const Q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));

const BLIT_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BLIT_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uDistortion;
  varying vec2 vUv;

  void main() {
    vec2 offset = vUv * 2.0 - 1.0;
    float r2 = dot(offset, offset);
    float k = uDistortion;
    float scale = 1.0 + k * (0.42 * r2 + 0.16 * r2 * r2);
    vec2 baseUv = offset * scale * 0.5 + 0.5;
    if (baseUv.x < 0.0 || baseUv.x > 1.0 || baseUv.y < 0.0 || baseUv.y > 1.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    vec3 color;
    if (k > 0.0001 && r2 > 0.0001) {
      float ca = k * r2 * 0.016;
      vec2 uvR = (offset * scale * (1.0 + ca)) * 0.5 + 0.5;
      vec2 uvB = (offset * scale * (1.0 - ca)) * 0.5 + 0.5;
      color.r = texture2D(tDiffuse, uvR).r;
      color.g = texture2D(tDiffuse, baseUv).g;
      color.b = texture2D(tDiffuse, uvB).b;
    } else {
      color = texture2D(tDiffuse, baseUv).rgb;
    }
    color *= 1.0 - 0.1 * k * r2 * r2;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * VR support with two paths:
 *  - Cardboard split-screen ("SBS"): two eye cameras rendered to linear targets,
 *    then a barrel-distortion pass blits each eye into half of the canvas.
 *  - WebXR: when the browser supports an immersive-vr session, rendering is
 *    delegated to Three's WebXRManager with the camera parented to a room anchor.
 *
 * Head tracking uses DeviceOrientation (with recentering and smoothing) and falls
 * back to pointer drag when sensors are denied or unavailable.
 */
export class VRMode {
  constructor({ scene, renderer, camera, cameraRig, bus, settings }) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    this.cameraRig = cameraRig;
    this.bus = bus;
    this.settings = settings;

    this.active = false;
    this.xr = { session: null };
    this.xrSupported = false;
    this.xrAnchor = null;

    this.eyeCameras = [
      new THREE.PerspectiveCamera(EYE_FOV, 1, 0.05, 70),
      new THREE.PerspectiveCamera(EYE_FOV, 1, 0.05, 70),
    ];
    this.rayCamera = new THREE.PerspectiveCamera(EYE_FOV, 1, 0.05, 70);
    this.targets = [null, null];
    this._targetSize = { w: 0, h: 0 };
    this._bufferSize = new THREE.Vector2();
    this._cssSize = new THREE.Vector2();
    this._clearColor = new THREE.Color();

    this.headQuaternion = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._rawQuat = new THREE.Quaternion();
    this._qTmp = new THREE.Quaternion();
    this._vTmp = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._smoothedRaw = null;
    this.recenterOffset = new THREE.Quaternion();
    this.gyroSession = false;
    this._orientation = null;
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this._lookPointer = null;
    this._entering = false;
    this._enteringXR = false;
    this._exitingSBS = false;
    this._requestedFullscreen = false;
    this.wakeLock = null;
    this._hintTimer = null;
    this._messageTimer = null;
    this._pendingMessage = null;
    this._elapsed = 0;

    this.gaze = { progress: 0, active: false, ready: false, label: '' };
    this.pickPrompt = null;

    this._dom = {};
    this._syncDom = this._syncDom.bind(this);

    if (typeof window.DeviceOrientationEvent === 'undefined') this.motionPermission = 'unsupported';
    else if (typeof window.DeviceOrientationEvent.requestPermission === 'function') this.motionPermission = 'prompt';
    else this.motionPermission = 'granted';

    this._initBlit();
    this.renderer.xr.enabled = true;
  }

  _initBlit() {
    this.blitMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uDistortion: { value: 0.18 },
      },
      vertexShader: BLIT_VERTEX,
      fragmentShader: BLIT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });
    this.blitScene = new THREE.Scene();
    this.blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blitMaterial);
    quad.frustumCulled = false;
    this.blitScene.add(quad);
  }

  // ------------------------------------------------------------------ setup

  init() {
    const byId = (id) => document.getElementById(id);
    this._dom = {
      overlay: byId('vr-overlay'),
      reticles: [byId('vr-reticle-left'), byId('vr-reticle-right')].filter(Boolean),
      rings: [byId('vr-ring-progress-left'), byId('vr-ring-progress-right')].filter(Boolean),
      label: byId('vr-gaze-label'),
      message: byId('vr-message'),
      pickPrompt: byId('vr-pick-prompt'),
      pickLabel: byId('vr-pick-label'),
      pickConfirm: byId('vr-pick-confirm'),
      pickCancel: byId('vr-pick-cancel'),
      exit: byId('vr-exit'),
      recenter: byId('vr-recenter'),
      motion: byId('vr-motion'),
      ipd: byId('vr-ipd'),
      ipdValue: byId('vr-ipd-value'),
      distortion: byId('vr-distortion'),
      distortionValue: byId('vr-distortion-value'),
      smoothing: byId('vr-smoothing'),
      smoothingValue: byId('vr-smoothing-value'),
      landscapeHint: byId('vr-landscape-hint'),
      xrNote: byId('vr-xr-note'),
    };
    for (const ring of this._dom.rings) {
      ring.style.strokeDasharray = `${RING_LENGTH} ${RING_LENGTH}`;
      ring.style.strokeDashoffset = String(RING_LENGTH);
    }

    this._bindDom();
    this._bindGlobalListeners();
    this._syncDom();
    this._setGazeDom(this.gaze);
    this._checkXRSupport();
    return this;
  }

  _bindDom() {
    const d = this._dom;
    const on = (el, handler) => {
      if (el) el.addEventListener('click', handler);
    };
    on(d.exit, () => this.exitSBS());
    on(d.recenter, () => this.recenter());
    on(d.motion, () => {
      this.requestMotionPermission();
    });
    on(d.pickConfirm, () => this.bus.emit('media:pickConfirm'));
    on(d.pickCancel, () => this.bus.emit('media:pickCancel'));

    const ranges = [
      [d.ipd, 'vr.ipd'],
      [d.distortion, 'vr.distortion'],
      [d.smoothing, 'vr.smoothing'],
    ];
    for (const [el, key] of ranges) {
      if (!el) continue;
      el.addEventListener('input', () => {
        this.settings.set(key, Number(el.value));
      });
    }
  }

  _bindGlobalListeners() {
    window.addEventListener('deviceorientation', (event) => this._onDeviceOrientation(event));
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (event) => this._onLookDown(event));
    canvas.addEventListener('pointermove', (event) => this._onLookMove(event));
    canvas.addEventListener('pointerup', (event) => this._onLookUp(event));
    canvas.addEventListener('pointercancel', (event) => this._onLookUp(event));

    document.addEventListener('fullscreenchange', () => {
      if (!this._requestedFullscreen) return;
      if (document.fullscreenElement) return;
      this._requestedFullscreen = false;
      if (this.active && !this.xr.session) this.exitSBS({ skipFullscreen: true });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (this.active && !this.xr.session) this._requestWakeLock();
      } else {
        this._releaseWakeLock();
      }
    });

    this.bus.on('settings:changed', ({ path }) => {
      if (path === '*' || path.startsWith('vr.') || path === 'accessibility.lowQuality') this._syncSliders();
    });

    this.bus.on('vr:changed', () => this._syncDom());

    this.bus.on('media:pickPrompt', (payload) => {
      if (!this.active || this.xr.session) {
        if (payload) this.bus.emit('media:pickCancel');
        return;
      }
      this.pickPrompt = payload || null;
      this._syncPickPrompt();
    });
  }

  async _checkXRSupport() {
    try {
      if (navigator.xr && typeof navigator.xr.isSessionSupported === 'function') {
        this.xrSupported = Boolean(await navigator.xr.isSessionSupported('immersive-vr'));
      }
    } catch {
      this.xrSupported = false;
    }
    this.bus.emit('vr:xrSupport', { supported: this.xrSupported });
  }

  // ----------------------------------------------------------------- motion

  requestMotionPermission() {
    if (this.motionPermission === 'unsupported') {
      this._notify('Motion sensors are not available on this device. Drag to look around instead.');
      return Promise.resolve(false);
    }
    if (this.motionPermission === 'granted') {
      if (this.active) this._notify('Motion tracking is on — move your phone to look around.');
      this._syncDom();
      return Promise.resolve(true);
    }
    if (typeof window.DeviceOrientationEvent.requestPermission !== 'function') {
      this.motionPermission = 'granted';
      this._syncDom();
      return Promise.resolve(true);
    }
    // Must be called directly from a user tap on iOS.
    let request;
    try {
      request = window.DeviceOrientationEvent.requestPermission();
    } catch (error) {
      console.warn('[VRMode] motion permission request failed', error);
      this.motionPermission = 'denied';
      this._syncDom();
      this._notify('Motion needs a direct tap on “Enable motion”. You can drag to look around instead.', 5600);
      return Promise.resolve(false);
    }
    return Promise.resolve(request)
      .then((result) => {
        if (result === 'granted') {
          this.motionPermission = 'granted';
          this._syncDom();
          this._notify('Motion tracking is on — move your phone to look around.');
          return true;
        }
        this.motionPermission = 'denied';
        this._syncDom();
        this._notify('Motion access was not granted. You can still drag to look around.', 5200);
        return false;
      })
      .catch((error) => {
        console.warn('[VRMode] motion permission request failed', error);
        this.motionPermission = 'denied';
        this._syncDom();
        this._notify('Motion needs a direct tap on “Enable motion”. You can drag to look around instead.', 5600);
        return false;
      });
  }

  _onDeviceOrientation(event) {
    if (!this.active || this.xr.session) return;
    if (event.alpha == null && event.beta == null && event.gamma == null) return;
    const angle =
      typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : window.orientation || 0;
    this._orientation = {
      alpha: degToRad(event.alpha || 0),
      beta: degToRad(event.beta || 0),
      gamma: degToRad(event.gamma || 0),
      orient: degToRad(angle),
    };
    if (!this.gyroSession) {
      this.gyroSession = true;
      this._clearLookPointer();
      this._syncMotionButton();
      this._hideMessage();
    }
  }

  _rawFromOrientation(o, out) {
    out.setFromEuler(this._euler.set(o.beta, o.alpha, -o.gamma, 'YXZ'));
    out.multiply(Q1);
    out.multiply(this._qTmp.setFromAxisAngle(ZEE, -o.orient));
    return out;
  }

  _setRecenterFrom(rawQuat) {
    this._vTmp.copy(FORWARD).applyQuaternion(rawQuat);
    const len = Math.hypot(this._vTmp.x, this._vTmp.z);
    if (len < 1e-4) {
      this.recenterOffset.identity();
      return;
    }
    const phi = Math.atan2(this._vTmp.x / len, -this._vTmp.z / len);
    this.recenterOffset.setFromAxisAngle(UP, phi);
  }

  recenter() {
    if (!this.active || this.xr.session) return;
    if (this.gyroSession && this._smoothedRaw) {
      this._setRecenterFrom(this._smoothedRaw);
      this.headQuaternion.copy(this.recenterOffset).multiply(this._smoothedRaw);
      this._notify('View recentered.', 1600);
    } else {
      this.desktopYaw = 0;
      this.desktopPitch = 0;
      this.headQuaternion.identity();
    }
  }

  // ------------------------------------------------------- enter/exit SBS

  async toggleSBS() {
    if (this.xr.session) return;
    if (this.active) this.exitSBS();
    else await this.enterSBS({ source: 'ui' });
  }

  async enterSBS() {
    if (this.active || this.xr.session || this._entering) return;
    this._entering = true;
    try {
      if (
        typeof window.DeviceOrientationEvent !== 'undefined' &&
        typeof window.DeviceOrientationEvent.requestPermission === 'function' &&
        this.motionPermission !== 'granted'
      ) {
        // Called synchronously inside the Enter VR tap so iOS accepts the request.
        await this.requestMotionPermission();
      }
      if (this.active || this.xr.session) return;
      this._activateSBS();
    } finally {
      this._entering = false;
    }
  }

  _activateSBS() {
    this.active = true;
    this.gyroSession = false;
    this._orientation = null;
    this._smoothedRaw = null;
    this.recenterOffset.identity();
    this.headQuaternion.identity();
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this._clearLookPointer();
    this.gaze = { progress: 0, active: false, ready: false, label: '' };
    this.pickPrompt = null;

    document.body.classList.add('vr-mode');
    document.body.classList.remove('xr-mode');
    this.cameraRig.setEnabled(false);
    this._setGazeDom(this.gaze);
    this._syncPickPrompt();
    this._syncDom();
    this._ensureTargets();

    this.bus.emit('vr:changed', { active: true, mode: 'sbs' });
    this._requestWakeLock();
    this._tryFullscreen();

    if (this._pendingMessage) {
      const pending = this._pendingMessage;
      this._pendingMessage = null;
      this._setVrMessage(pending.message, pending.duration);
    } else if (!window.isSecureContext) {
      this._setVrMessage('Motion sensors need HTTPS. Drag to look around instead.', 5200);
    } else {
      this._setVrMessage('Move your phone to look around. On desktop or without motion, drag to look.', 4600);
    }
    clearTimeout(this._hintTimer);
    this._hintTimer = setTimeout(() => {
      this._hintTimer = null;
      if (!this.active || this.gyroSession) return;
      if (this._pendingMessage) return;
      if (this.motionPermission === 'denied') return;
      this._setVrMessage('Drag to look around. On a phone, tap “Enable motion” for head tracking.', 4800);
    }, 900);
  }

  exitSBS({ skipFullscreen = false } = {}) {
    if (!this.active || this.xr.session) return;
    this._exitingSBS = true;
    this.active = false;
    clearTimeout(this._hintTimer);
    this._hintTimer = null;
    this._clearLookPointer();
    this.gyroSession = false;
    this._orientation = null;
    this._smoothedRaw = null;
    this.headQuaternion.identity();
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this._releaseWakeLock();
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* orientation lock not supported here */
    }
    const wasFullscreen = this._requestedFullscreen;
    this._requestedFullscreen = false;
    if (!skipFullscreen && wasFullscreen && document.fullscreenElement) {
      try {
        document.exitFullscreen?.().catch?.(() => {});
      } catch {
        /* ignore */
      }
    }
    document.body.classList.remove('vr-mode', 'xr-mode');
    this.cameraRig.setEnabled(true);
    this.cameraRig.update(0.016);
    this._resetRendererState();
    this._resetClearColor();
    this.gaze = { progress: 0, active: false, ready: false, label: '' };
    this.pickPrompt = null;
    this._setGazeDom(this.gaze);
    this._syncPickPrompt();
    this._hideMessage();
    this.bus.emit('media:pickCancel');
    this.bus.emit('vr:changed', { active: false, mode: 'none' });
    this._exitingSBS = false;
  }

  _resetRendererState() {
    const renderer = this.renderer;
    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    const size = renderer.getSize(this._cssSize);
    renderer.setViewport(0, 0, Math.max(1, size.x), Math.max(1, size.y));
  }

  _resetClearColor() {
    this.renderer.setClearColor(0x05060c, 1);
  }

  async _tryFullscreen() {
    try {
      if (!document.fullscreenElement && !document.documentElement.requestFullscreen) return;
    } catch {
      return;
    }
    try {
      if (!document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          await document.documentElement.requestFullscreen();
        }
        if (!this.active) {
          if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
          return;
        }
        this._requestedFullscreen = Boolean(document.fullscreenElement);
      }
    } catch {
      this._requestedFullscreen = false;
    }
    try {
      const p = screen.orientation?.lock?.('landscape');
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* orientation lock needs fullscreen and is optional */
    }
  }

  // --------------------------------------------------------------- wake lock

  async _requestWakeLock() {
    if (!this.active || this.wakeLock || !('wakeLock' in navigator)) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.active) {
        sentinel.release?.().catch?.(() => {});
        return;
      }
      this.wakeLock = sentinel;
      sentinel.addEventListener?.('release', () => {
        if (this.wakeLock === sentinel) this.wakeLock = null;
      });
    } catch {
      this.wakeLock = null;
    }
  }

  _releaseWakeLock() {
    const sentinel = this.wakeLock;
    this.wakeLock = null;
    try {
      sentinel?.release?.().catch?.(() => {});
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------- input look

  _onLookDown(event) {
    if (!this.active || this.xr.session || this.gyroSession) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this._lookPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      this.renderer.domElement.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    event.preventDefault();
  }

  _onLookMove(event) {
    const p = this._lookPointer;
    if (!p || p.id !== event.pointerId) return;
    const dx = event.clientX - p.x;
    const dy = event.clientY - p.y;
    p.x = event.clientX;
    p.y = event.clientY;
    if (!this.active || this.xr.session || this.gyroSession) return;
    this.desktopYaw -= dx * 0.0036;
    this.desktopPitch = clamp(this.desktopPitch - dy * 0.0036, -1.1, 1.1);
    if (event.cancelable) event.preventDefault();
  }

  _onLookUp(event) {
    if (this._lookPointer && this._lookPointer.id === event.pointerId) this._clearLookPointer();
  }

  _clearLookPointer() {
    if (!this._lookPointer) return;
    const id = this._lookPointer.id;
    this._lookPointer = null;
    try {
      this.renderer.domElement.releasePointerCapture(id);
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------- WebXR

  async enterXR() {
    if (this.xr.session || this._enteringXR) return;
    if (!navigator.xr) {
      this.bus.emit('ui:toast', { message: 'WebXR is not available in this browser.', type: 'info' });
      return;
    }
    this._enteringXR = true;
    try {
      if (this.active) this.exitSBS();
      let session = null;
      try {
        session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
      } catch {
        session = await navigator.xr.requestSession('immersive-vr');
      }
      const features = session.enabledFeatures;
      const hasFloor = features ? Array.from(features).includes('local-floor') : true;
      this.renderer.xr.setReferenceSpaceType(hasFloor ? 'local-floor' : 'local');

      const anchor = new THREE.Group();
      anchor.name = 'xr-anchor';
      anchor.position.set(CAMERA_BASE.x, hasFloor ? 0 : CAMERA_BASE.y, CAMERA_BASE.z);
      this.scene.add(anchor);
      anchor.add(this.camera);
      this.camera.position.set(0, 0, 0);
      this.camera.quaternion.identity();
      this.xrAnchor = anchor;
      this.xr.session = session;
      this.active = true;
      this.cameraRig.setEnabled(false);
      this.gaze = { progress: 0, active: false, ready: false, label: '' };
      this.pickPrompt = null;
      document.body.classList.add('vr-mode', 'xr-mode');
      this._syncDom();

      session.addEventListener('end', () => this._onXRSessionEnd(session));
      this.bus.emit('vr:changed', { active: true, mode: 'xr' });

      try {
        await this.renderer.xr.setSession(session);
      } catch (error) {
        console.warn('[VRMode] WebXR session failed to start', error);
        this._onXRSessionEnd(session);
        try {
          await session.end();
        } catch {
          /* already ended */
        }
        this.bus.emit('ui:toast', { message: 'Could not start the WebXR session.', type: 'error' });
      }
    } catch (error) {
      console.warn('[VRMode] WebXR unavailable', error);
      this.bus.emit('ui:toast', {
        message: 'WebXR could not start. Use “Enter VR” for Cardboard split-screen instead.',
        type: 'info',
        duration: 5000,
      });
    } finally {
      this._enteringXR = false;
    }
  }

  _onXRSessionEnd(session) {
    if (this.xr.session !== session) return;
    this.xr.session = null;
    this.active = false;
    document.body.classList.remove('vr-mode', 'xr-mode');
    if (this.xrAnchor) {
      this.xrAnchor.remove(this.camera);
      this.scene.remove(this.xrAnchor);
      this.xrAnchor = null;
    }
    if (this.camera.parent !== this.scene) this.scene.add(this.camera);
    this.camera.position.set(CAMERA_BASE.x, CAMERA_BASE.y, CAMERA_BASE.z);
    this.camera.rotation.set(0, 0, 0);
    this.cameraRig.setEnabled(true);
    this.cameraRig.update(0.016);
    this.gaze = { progress: 0, active: false, ready: false, label: '' };
    this.bus.emit('vr:changed', { active: false, mode: 'none' });
  }

  // ------------------------------------------------------------- frame loop

  get usingXR() {
    return Boolean(this.xr.session);
  }

  getRayCamera() {
    if (this.xr.session) return this.camera;
    if (this.active) return this.rayCamera;
    return this.cameraRig.camera;
  }

  getViewCamera() {
    if (this.xr.session) return this.camera;
    if (this.active) return this.eyeCameras[0];
    return this.cameraRig.camera;
  }

  _ensureTargets() {
    const renderer = this.renderer;
    renderer.getDrawingBufferSize(this._bufferSize);
    const bw = Math.max(2, Math.floor(this._bufferSize.x));
    const bh = Math.max(2, Math.floor(this._bufferSize.y));
    const halfW = Math.max(1, Math.floor(bw / 2));
    const low = Boolean(this.settings.state.accessibility.lowQuality);
    const cap = low ? 1024 : 1440;
    const scale = Math.min(1, cap / halfW, cap / bh);
    const w = Math.max(1, Math.round(halfW * scale));
    const h = Math.max(1, Math.round(bh * scale));
    const aspect = halfW / bh;
    for (const cam of this.eyeCameras) {
      if (Math.abs(cam.aspect - aspect) > 1e-4) {
        cam.aspect = aspect;
        cam.updateProjectionMatrix();
      }
    }
    if (Math.abs(this.rayCamera.aspect - aspect) > 1e-4) {
      this.rayCamera.aspect = aspect;
      this.rayCamera.updateProjectionMatrix();
    }
    if (this.targets[0] && this._targetSize.w === w && this._targetSize.h === h) return;
    this._targetSize = { w, h };
    for (let i = 0; i < 2; i++) {
      this.targets[i]?.dispose();
      const rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
      rt.texture.generateMipmaps = false;
      this.targets[i] = rt;
    }
  }

  _applyHeadToCameras() {
    const base = this.cameraRig.basePosition;
    const ipd = clamp(this.settings.state.vr.ipd, 55, 72) / 1000;
    const half = ipd / 2;
    this._right.set(1, 0, 0).applyQuaternion(this.headQuaternion);
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? -1 : 1;
      const cam = this.eyeCameras[i];
      cam.position.set(
        base.x + this._right.x * half * sign,
        base.y + this._right.y * half * sign,
        base.z + this._right.z * half * sign,
      );
      cam.quaternion.copy(this.headQuaternion);
      cam.updateMatrixWorld(true);
    }
    this.rayCamera.position.copy(base);
    this.rayCamera.quaternion.copy(this.headQuaternion);
    this.rayCamera.updateMatrixWorld(true);
  }

  update(dt, elapsed) {
    this._elapsed = elapsed;
    if (this.xr.session) return;
    if (!this.active) return;
    const step = clamp(dt, 0, 0.05);
    this._ensureTargets();

    if (this.gyroSession && this._orientation) {
      this._rawFromOrientation(this._orientation, this._rawQuat);
      if (!this._smoothedRaw) {
        this._smoothedRaw = this._rawQuat.clone();
        this._setRecenterFrom(this._smoothedRaw);
      }
      const smoothing = clamp(this.settings.state.vr.smoothing, 0, 1);
      const rate = lerp(45, 5.4, smoothing);
      const k = 1 - Math.exp(-step * rate);
      this._smoothedRaw.slerp(this._rawQuat, k);
      this.headQuaternion.copy(this.recenterOffset).multiply(this._smoothedRaw);
    } else {
      this.headQuaternion.setFromEuler(this._euler.set(this.desktopPitch, this.desktopYaw, 0, 'YXZ'));
    }

    this._applyHeadToCameras();
  }

  render(dt) {
    if (this.xr.session) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
      return true;
    }
    if (!this.active) return false;
    this._renderSBS();
    return true;
  }

  _renderSBS() {
    const renderer = this.renderer;
    this._ensureTargets();
    this._applyHeadToCameras();

    for (let i = 0; i < 2; i++) {
      const rt = this.targets[i];
      renderer.setRenderTarget(rt);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, rt.width, rt.height);
      renderer.render(this.scene, this.eyeCameras[i]);
    }

    renderer.setRenderTarget(null);
    const size = renderer.getSize(this._cssSize);
    const cssW = Math.max(2, Math.floor(size.x || window.innerWidth));
    const cssH = Math.max(2, Math.floor(size.y || window.innerHeight));

    renderer.getClearColor(this._clearColor);
    const savedAlpha = renderer.getClearAlpha();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cssW, cssH);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, true);
    renderer.setClearColor(this._clearColor, savedAlpha);

    const half = Math.floor(cssW / 2);
    const widths = [half, cssW - half];
    this.blitMaterial.uniforms.uDistortion.value = clamp(this.settings.state.vr.distortion, 0, 0.6);
    for (let i = 0; i < 2; i++) {
      const x = i === 0 ? 0 : half;
      renderer.setViewport(x, 0, widths[i], cssH);
      renderer.setScissor(x, 0, widths[i], cssH);
      renderer.setScissorTest(true);
      this.blitMaterial.uniforms.tDiffuse.value = this.targets[i].texture;
      renderer.render(this.blitScene, this.blitCamera);
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cssW, cssH);
  }

  // ------------------------------------------------------------ gaze / DOM

  setGaze(payload) {
    const next = payload || { progress: 0, active: false, ready: false, label: '' };
    this.gaze = next;
    this._setGazeDom(next);
  }

  _setGazeDom(payload) {
    const d = this._dom;
    if (!d || !d.rings) return;
    const progress = clamp(Number(payload?.progress) || 0, 0, 1);
    const dash = RING_LENGTH * (1 - progress);
    for (const ring of d.rings) ring.style.strokeDashoffset = String(dash);
    for (const reticle of d.reticles) {
      reticle.classList.toggle('is-active', Boolean(payload?.active));
      reticle.classList.toggle('is-ready', Boolean(payload?.ready));
    }
    if (d.label) {
      const text = payload?.active && payload?.label ? payload.label : '';
      if (d.label.textContent !== text) d.label.textContent = text;
      d.label.classList.toggle('is-visible', Boolean(text));
    }
  }

  _syncPickPrompt() {
    const el = this._dom.pickPrompt;
    if (!el) return;
    const active = Boolean(this.pickPrompt && this.active && !this.xr.session);
    el.classList.toggle('is-visible', active);
    el.setAttribute('aria-hidden', active ? 'false' : 'true');
    if (active && this._dom.pickLabel) {
      this._dom.pickLabel.textContent = `Load an image or video onto ${this.pickPrompt.label}?`;
    }
  }

  _notify(message, duration = 4200) {
    this.bus.emit('ui:toast', { message, type: 'info', duration });
    if (this.active) this._setVrMessage(message, duration);
    else this._pendingMessage = { message, duration };
  }

  _setVrMessage(message, duration = 4200) {
    const el = this._dom.message;
    clearTimeout(this._messageTimer);
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    this._pendingMessage = null;
    this._messageTimer = setTimeout(() => {
      el.classList.remove('is-visible');
    }, duration);
  }

  _hideMessage() {
    clearTimeout(this._messageTimer);
    this._dom.message?.classList.remove('is-visible');
  }

  _syncMotionButton() {
    const btn = this._dom.motion;
    if (!btn) return;
    if (this.motionPermission === 'unsupported') {
      btn.textContent = 'No motion sensor';
      btn.disabled = true;
    } else if (this.motionPermission === 'granted') {
      btn.textContent = 'Motion on';
      btn.disabled = true;
    } else if (this.motionPermission === 'denied') {
      btn.textContent = 'Retry motion';
      btn.disabled = false;
    } else {
      btn.textContent = 'Enable motion';
      btn.disabled = false;
    }
  }

  _syncSliders() {
    const d = this._dom;
    const s = this.settings.state.vr;
    if (d.ipd) d.ipd.value = String(s.ipd);
    if (d.ipdValue) d.ipdValue.textContent = `${Math.round(s.ipd)} mm`;
    if (d.distortion) d.distortion.value = String(s.distortion);
    if (d.distortionValue) d.distortionValue.textContent = `${Math.round(s.distortion * 100)}%`;
    if (d.smoothing) d.smoothing.value = String(s.smoothing);
    if (d.smoothingValue) d.smoothingValue.textContent = `${Math.round(s.smoothing * 100)}%`;
  }

  _syncDom() {
    if (!this._dom) return;
    this._syncSliders();
    this._syncMotionButton();
    this._syncPickPrompt();
  }

  dispose() {
    clearTimeout(this._hintTimer);
    clearTimeout(this._messageTimer);
    this._releaseWakeLock();
    for (const rt of this.targets) rt?.dispose();
    this.targets = [null, null];
    this.blitMaterial?.dispose();
  }
}
